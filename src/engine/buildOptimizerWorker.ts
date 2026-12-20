import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState } from '../types/pob2';
import {
  runBuildOptimization,
  type BuildOptimizationResult,
  type BuildOptimizerHooks,
  type BuildOptimizerRequest,
} from './buildOptimizer';

type WorkerInboundMessage =
  | { kind: 'init'; bundle: LoadedPob2Bundle }
  | { kind: 'run'; requestId: number; baseState: Pob2BuildState; req: BuildOptimizerRequest };

type WorkerOutboundMessage =
  | { kind: 'progress'; requestId: number; note: string }
  | { kind: 'done'; requestId: number; result: BuildOptimizationResult }
  | { kind: 'error'; requestId: number; message: string };

const MAIN_THREAD_FALLBACK_BUDGET_CAP_MS = 1000;

const workerScope = typeof self !== 'undefined' && typeof window === 'undefined' ? self : null;
if (workerScope && typeof workerScope.postMessage === 'function') {
  let cachedBundle: LoadedPob2Bundle | null = null;
  workerScope.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
    const msg = event.data;
    if (msg.kind === 'init') {
      // Keeping the bundle reference alive inside the long-lived worker keeps
      // anchorSteiner's WeakMap<Pob2TreeData, ...> warm across runs.
      cachedBundle = msg.bundle;
      return;
    }
    const { requestId, baseState, req } = msg;
    try {
      if (!cachedBundle) {
        throw new Error('optimizer worker bundle not initialized');
      }
      const result = runBuildOptimization(cachedBundle, baseState, req, {
        onProgress: (note) => {
          (workerScope.postMessage as (m: WorkerOutboundMessage) => void)({
            kind: 'progress',
            requestId,
            note,
          });
        },
      });
      (workerScope.postMessage as (m: WorkerOutboundMessage) => void)({
        kind: 'done',
        requestId,
        result,
      });
    } catch (err) {
      (workerScope.postMessage as (m: WorkerOutboundMessage) => void)({
        kind: 'error',
        requestId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

let sharedWorker: Worker | null = null;
let sharedBundleRef: LoadedPob2Bundle | null = null;
let nextRequestId = 1;
let workerQueue: Promise<unknown> = Promise.resolve();

function resetSharedWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
    sharedBundleRef = null;
  }
}

function getOrCreateWorker(bundle: LoadedPob2Bundle): Worker | null {
  try {
    if (!sharedWorker) {
      sharedWorker = new Worker(new URL('./buildOptimizerWorker.ts', import.meta.url), {
        type: 'module',
      });
      sharedBundleRef = null;
    }
    if (sharedBundleRef !== bundle) {
      sharedWorker.postMessage({ kind: 'init', bundle } satisfies WorkerInboundMessage);
      sharedBundleRef = bundle;
    }
    return sharedWorker;
  } catch {
    resetSharedWorker();
    return null;
  }
}

function runCappedMainThreadFallback(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  req: BuildOptimizerRequest,
  hooks: BuildOptimizerHooks,
): BuildOptimizationResult {
  const cappedMs = Math.min(req.budgetMs ?? MAIN_THREAD_FALLBACK_BUDGET_CAP_MS, MAIN_THREAD_FALLBACK_BUDGET_CAP_MS);
  hooks.onProgress?.(`백그라운드 워커 불가 — 메인 스레드 단축 탐색(≤${cappedMs}ms)으로 실행합니다…`);
  return runBuildOptimization(bundle, baseState, { ...req, budgetMs: cappedMs }, hooks);
}

/**
 * Runs the 2-Stage Steiner GA/SA build optimizer in a long-lived Web Worker when running
 * in a browser/Tauri webview (preserving the anchor metric WeakMap cache and preventing UI jank)
 * and falls back cleanly to in-process execution in Node/Vitest or environments without `Worker`.
 */
export async function runBuildOptimizationInWorker(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  req: BuildOptimizerRequest = {},
  hooks: BuildOptimizerHooks = {},
): Promise<BuildOptimizationResult> {
  if (hooks.signal?.aborted) {
    throw new Error('aborted');
  }
  if (typeof Worker === 'undefined' || typeof window === 'undefined') {
    return runBuildOptimization(bundle, baseState, req, hooks);
  }

  const job = async (): Promise<BuildOptimizationResult> => {
    if (hooks.signal?.aborted) {
      throw new Error('aborted');
    }
    const worker = getOrCreateWorker(bundle);
    if (!worker) {
      return runCappedMainThreadFallback(bundle, baseState, req, hooks);
    }

    const requestId = nextRequestId++;
    return new Promise<BuildOptimizationResult>((resolve, reject) => {
      const cleanup = () => {
        hooks.signal?.removeEventListener('abort', onAbort);
        worker.onmessage = null;
        worker.onerror = null;
      };
      const onAbort = () => {
        cleanup();
        // Terminate to immediately interrupt CPU work inside the worker.
        resetSharedWorker();
        reject(new Error('aborted'));
      };
      hooks.signal?.addEventListener('abort', onAbort, { once: true });

      worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
        const msg = event.data;
        if (msg.requestId !== requestId) return;
        if (msg.kind === 'progress') {
          hooks.onProgress?.(msg.note);
        } else if (msg.kind === 'done') {
          cleanup();
          resolve(msg.result);
        } else if (msg.kind === 'error') {
          cleanup();
          reject(new Error(msg.message));
        }
      };
      worker.onerror = (err) => {
        cleanup();
        resetSharedWorker();
        try {
          resolve(runCappedMainThreadFallback(bundle, baseState, req, hooks));
        } catch {
          reject(new Error(err.message || 'optimizer worker failed'));
        }
      };

      worker.postMessage({
        kind: 'run',
        requestId,
        baseState,
        req,
      } satisfies WorkerInboundMessage);
    });
  };

  const run = workerQueue.then(job, job);
  workerQueue = run.catch(() => undefined);
  return run;
}
