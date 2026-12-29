import { rankTimelessSeeds } from '../engine/timelessRanker';
import type { TimelessSearchRequest, TimelessSearchResponse, TimelessSeedTable } from '../types/timeless';
import type { TimelessWorkerRequest, TimelessWorkerResponse } from '../workers/timelessSearchWorker';

let sharedWorker: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<
  number,
  { resolve: (res: TimelessSearchResponse) => void; reject: (err: Error) => void }
>();

function getSearchWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (!sharedWorker) {
    try {
      sharedWorker = new Worker(new URL('../workers/timelessSearchWorker.ts', import.meta.url), {
        type: 'module',
      });
      sharedWorker.onmessage = (event: MessageEvent<TimelessWorkerResponse>) => {
        const msg = event.data;
        const job = pending.get(msg.id);
        if (!job) return;
        pending.delete(msg.id);
        if (msg.ok && msg.result) job.resolve(msg.result);
        else job.reject(new Error(msg.error ?? 'Timeless search worker failed'));
      };
      sharedWorker.onerror = (event: ErrorEvent) => {
        const message = event.message || 'Timeless search worker crashed';
        for (const job of pending.values()) job.reject(new Error(message));
        pending.clear();
        sharedWorker?.terminate();
        sharedWorker = null;
      };
    } catch {
      sharedWorker = null;
      return null;
    }
  }
  return sharedWorker;
}

/**
 * Runs `rankTimelessSeeds` off the main thread in `timelessSearchWorker.ts` when Web Workers are
 * available (avoiding UI jank on 30,899-seed LUT tables) and falls back synchronously in Node/tests.
 */
export async function searchTimelessSeedsAsync(
  table: TimelessSeedTable,
  request: TimelessSearchRequest,
): Promise<TimelessSearchResponse> {
  // Small local ledgers (< 500 seeds) rank in < 1ms synchronously without structured-clone overhead.
  if (table.seeds.length < 500) {
    return rankTimelessSeeds(table, request);
  }
  const worker = getSearchWorker();
  if (!worker) {
    return rankTimelessSeeds(table, request);
  }
  const id = nextRequestId++;
  return new Promise<TimelessSearchResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, table, request } satisfies TimelessWorkerRequest);
  });
}

export function disposeTimelessSearchWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
  for (const job of pending.values()) {
    job.reject(new Error('Timeless search worker disposed'));
  }
  pending.clear();
}
