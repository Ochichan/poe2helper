import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState } from '../types/pob2';
import {
  runBuildOptimization,
  type BuildOptimizationResult,
  type BuildOptimizerHooks,
  type BuildOptimizerRequest,
} from './buildOptimizer';

interface WorkerInboundMessage {
  bundle: LoadedPob2Bundle;
  baseState: Pob2BuildState;
  req: BuildOptimizerRequest;
}

type WorkerOutboundMessage =
  | { kind: 'progress'; note: string }
  | { kind: 'done'; result: BuildOptimizationResult }
  | { kind: 'error'; message: string };

const workerScope = typeof self !== 'undefined' && typeof window === 'undefined' ? self : null;
if (workerScope && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
    try {
      const { bundle, baseState, req } = event.data;
      const result = runBuildOptimization(bundle, baseState, req, {
        onProgress: (note) => {
          (workerScope.postMessage as (msg: WorkerOutboundMessage) => void)({ kind: 'progress', note });
        },
      });
      (workerScope.postMessage as (msg: WorkerOutboundMessage) => void)({ kind: 'done', result });
    } catch (err) {
      (workerScope.postMessage as (msg: WorkerOutboundMessage) => void)({
        kind: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

/**
 * Runs the 2-Stage Steiner GA/SA build optimizer in a dedicated Web Worker when running
 * in a browser/Tauri webview (preventing UI jank) and falls back cleanly to in-process
 * execution in Node/Vitest or environments without `Worker`.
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

  return new Promise<BuildOptimizationResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./buildOptimizerWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      // Fallback if bundler/runtime forbids module workers.
      resolve(runBuildOptimization(bundle, baseState, req, hooks));
      return;
    }

    const cleanup = () => {
      hooks.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      cleanup();
      reject(new Error('aborted'));
    };
    hooks.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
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
      // Fallback to in-process execution on worker load failure
      try {
        resolve(runBuildOptimization(bundle, baseState, req, hooks));
      } catch {
        reject(new Error(err.message || 'optimizer worker failed'));
      }
    };

    worker.postMessage({ bundle, baseState, req } satisfies WorkerInboundMessage);
  });
}
