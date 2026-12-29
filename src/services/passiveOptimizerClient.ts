import {
  runDeepPassiveTreeOptimization,
  type PassiveOptProgress,
  type PassiveOptRequest,
  type PassiveOptResult,
} from '../engine/passiveTreeOptimizer';
import type { LoadedPob2Bundle } from './pob2DataLoader';
import type { Pob2BuildState } from '../types/pob2';
import type { PassiveOptWorkerMessage, PassiveOptWorkerRequest } from '../workers/passiveOptimizerWorker';

let nextJobId = 1;

/**
 * Runs the deep mathematical passive tree optimizer off the main thread in a dedicated Web Worker
 * (streaming live progress and supporting instant AbortSignal cancellation via worker.terminate()),
 * and falls back synchronously in Node/Vitest environments where `Worker` is unavailable.
 */
export function runPassiveOptimizationAsync(
  bundle: LoadedPob2Bundle,
  baseState: Pob2BuildState,
  request: PassiveOptRequest,
  options: {
    onProgress?: (progress: PassiveOptProgress) => void;
    signal?: AbortSignal;
  } = {},
): Promise<PassiveOptResult> {
  if (options.signal?.aborted) {
    return Promise.reject(new DOMException('최적화가 취소되었습니다.', 'AbortError'));
  }

  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return Promise.resolve(
      runDeepPassiveTreeOptimization(bundle, baseState, request, {
        onProgress: options.onProgress,
        shouldAbort: () => Boolean(options.signal?.aborted),
      }),
    );
  }

  return new Promise<PassiveOptResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/passiveOptimizerWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      // Fallback to synchronous execution if worker creation is blocked by CSP or runtime
      try {
        resolve(
          runDeepPassiveTreeOptimization(bundle, baseState, request, {
            onProgress: options.onProgress,
            shouldAbort: () => Boolean(options.signal?.aborted),
          }),
        );
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
      return;
    }

    const id = nextJobId++;
    let settled = false;

    const cleanup = () => {
      options.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('최적화가 취소되었습니다.', 'AbortError'));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<PassiveOptWorkerMessage>) => {
      const msg = event.data;
      if (msg.id !== id) return;
      if (msg.kind === 'progress') {
        options.onProgress?.(msg.progress);
      } else if (msg.kind === 'result') {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(msg.result);
      } else if (msg.kind === 'error') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(msg.error));
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(event.message || '패시브 최적화 워커 실행 중 오류가 발생했습니다.'));
    };

    worker.postMessage({ id, bundle, baseState, request } satisfies PassiveOptWorkerRequest);
  });
}
