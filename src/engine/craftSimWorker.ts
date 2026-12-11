import type { CraftDb } from '../types/craftDb';
import { runCraftSimulation, type CraftPlan, type CraftResult } from './craftSimEngine';

type Reply = { result: CraftResult } | { error: string };
if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (event: MessageEvent<{ db: CraftDb; plan: CraftPlan }>) => {
    try { self.postMessage({ result: runCraftSimulation(event.data.db, event.data.plan) }); }
    catch (error) { self.postMessage({ error: error instanceof Error ? error.message : '시뮬레이션 실패' }); }
  };
}

export function runCraftSimulationInWorker(db: CraftDb, plan: CraftPlan, signal?: AbortSignal): Promise<CraftResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('시뮬레이션 취소')); return; }
    const worker = new Worker(new URL('./craftSimWorker.ts', import.meta.url), { type: 'module' });
    const cleanup = () => { worker.terminate(); signal?.removeEventListener('abort', abort); };
    const abort = () => { cleanup(); reject(new Error('시뮬레이션 취소')); };
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = (event: MessageEvent<Reply>) => {
      cleanup();
      if ('result' in event.data) resolve(event.data.result);
      else reject(new Error(event.data.error));
    };
    worker.onerror = event => { cleanup(); reject(new Error(event.message || '시뮬레이션 실패')); };
    try { worker.postMessage({ db, plan }); } catch (e) { cleanup(); reject(e); }
  });
}
