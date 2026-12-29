import {
  runDeepPassiveTreeOptimization,
  type PassiveOptProgress,
  type PassiveOptRequest,
  type PassiveOptResult,
} from '../engine/passiveTreeOptimizer';
import type { LoadedPob2Bundle } from '../services/pob2DataLoader';
import type { Pob2BuildState } from '../types/pob2';

export interface PassiveOptWorkerRequest {
  id: number;
  bundle: LoadedPob2Bundle;
  baseState: Pob2BuildState;
  request: PassiveOptRequest;
}

export type PassiveOptWorkerMessage =
  | { id: number; kind: 'progress'; progress: PassiveOptProgress }
  | { id: number; kind: 'result'; result: PassiveOptResult }
  | { id: number; kind: 'error'; error: string };

self.onmessage = (event: MessageEvent<PassiveOptWorkerRequest>) => {
  const { id, bundle, baseState, request } = event.data;
  try {
    let lastPostedAt = 0;
    const result = runDeepPassiveTreeOptimization(bundle, baseState, request, {
      onProgress: (progress) => {
        const now = performance.now();
        if (now - lastPostedAt >= 60 || progress.phase === 'verifying') {
          lastPostedAt = now;
          self.postMessage({ id, kind: 'progress', progress } satisfies PassiveOptWorkerMessage);
        }
      },
    });
    self.postMessage({ id, kind: 'result', result } satisfies PassiveOptWorkerMessage);
  } catch (err) {
    self.postMessage({
      id,
      kind: 'error',
      error: err instanceof Error ? err.message : String(err),
    } satisfies PassiveOptWorkerMessage);
  }
};
